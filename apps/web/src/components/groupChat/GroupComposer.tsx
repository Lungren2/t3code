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
import { AnimatePresence, motion } from "motion/react";
import { spring } from "~/lib/springs";
import { useEffect, useId, useState, type ClipboardEvent, type RefObject } from "react";
import { create } from "zustand";
import type { ComposerImageAttachment } from "../../composerDraftStore";
import { isImageAttachment } from "../../types";
import {
  getUploadedAttachments,
  releaseDraftAttachment,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { ComposerAttachmentMediaRow } from "../chat/ComposerAttachmentStrip";
import { composerImageDedupKey } from "../chat/composerAttachmentFiles";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import type { PreparingComposerImage } from "../chat/preparingComposerImages";
import { composerImageAttachment, prepareComposerImage } from "../chat/useComposerAttachmentIntake";
import { groupImagePaste } from "./groupImagePaste";
import { cn, randomUUID } from "../../lib/utils";
import { senderTone } from "./GroupAvatar";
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
  images: readonly ComposerImageAttachment[];
  preparing: readonly PreparingComposerImage[];
  imageError?: string | null;
  member?: MemberDraft | undefined;
  reply?: { room: GroupChatRoom; message: GroupChatMessage } | undefined;
}
const blank: Draft = { text: "", targets: new Map(), images: [], preparing: [] };
const drafts = create<Record<string, Draft | undefined>>(() => ({}));

function releaseImage(image: ComposerImageAttachment) {
  releaseDraftAttachment(image);
  URL.revokeObjectURL(image.previewUrl);
}

async function prepareImages(key: string, pending: readonly PreparingComposerImage[]) {
  for (const item of pending) {
    if (!drafts.getState()[key]?.preparing.includes(item)) continue;
    const result = await prepareComposerImage(item.file);
    const current = drafts.getState()[key];
    if (!current?.preparing.includes(item)) continue;
    const next = { ...current, preparing: current.preparing.filter((image) => image !== item) };
    if (result.file) {
      const image = composerImageAttachment(item.id, result.file);
      const fingerprint = composerImageDedupKey(image);
      if (next.images.some((other) => composerImageDedupKey(other) === fingerprint)) {
        URL.revokeObjectURL(image.previewUrl);
      } else {
        next.images = [...next.images, image];
      }
    } else {
      next.imageError = result.error;
    }
    drafts.setState({ [key]: next });
  }
}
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
  const { reply, text, targets, member, images, preparing } = draft;
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const hasImages = images.length + preparing.length > 0;
  const uploaded = useAttachmentUploadStore(({ uploadsByImageId }) =>
    images.every(({ id }) => {
      const upload = uploadsByImageId[id];
      return upload?.status === "ready" && upload.environmentId === environmentId;
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the upload queue survives navigation between rooms
  useEffect(() => {
    for (const image of images) startAttachmentUpload({ environmentId, image });
  }, [environmentId, images]);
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
  const canCreate = !!group && !member && !reply && !hasMentions && !hasImages;
  const listId = useId();
  const position = Math.min(cursor ?? text.length, text.length);
  const lengthWarning = getComposerLengthWarning(post.text.length, GROUP_CHAT_MESSAGE_MAX_CHARS, m);
  const canSend =
    !busy &&
    !lengthWarning &&
    preparing.length === 0 &&
    uploaded &&
    (!!post.text || images.length > 0) &&
    (!member || (!!template && !!group));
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
    drafts.setState((state) => ({ [key]: { ...(state[key] ?? blank), ...change } }));
  };
  const paste = (event: ClipboardEvent<HTMLElement>) => {
    const current = drafts.getState()[key] ?? blank;
    if (busy || current.member) return;
    const result = groupImagePaste(event, current.images.length + current.preparing.length);
    if (!result) return;
    edit({ preparing: [...current.preparing, ...result.pending], imageError: result.error });
    void prepareImages(key, result.pending);
  };
  const removeImage = (id: string) => {
    const image = images.find((item) => item.id === id);
    if (image) releaseImage(image);
    edit({
      images: images.filter((item) => item.id !== id),
      preparing: preparing.filter((item) => item.id !== id),
      imageError: null,
    });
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
    for (const image of sent.images) releaseImage(image);
    const current = drafts.getState()[key];
    if (current !== sent) {
      if (current && sent.images.length) {
        drafts.setState({
          [key]: {
            ...current,
            images: current.images.filter((image) => !sent.images.includes(image)),
          },
        });
      }
      return;
    }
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
      else setError(gt`Clear the reply, images and mentions before starting a thread.`);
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
        const attachments = getUploadedAttachments({ environmentId, images });
        if (!attachments) return;
        await send({
          type: "post",
          id: randomUUID(),
          text: post.text,
          ...(attachments.length ? { attachments: attachments.filter(isImageAttachment) } : {}),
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
  ) : (
    <AnimatePresence initial={false} mode="popLayout">
      {hasMentions && (
        <motion.span
          key={post.inlineMentions.length}
          className="inline-block text-xs text-muted-foreground"
          initial={{ opacity: 0, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          transition={spring.fast}
          exit={{ opacity: 0, y: -2, transition: spring.fast.exit }}
        >
          {post.all ? (
            gt`Notify everyone (${{ count: names.size }})`
          ) : (
            <T>Notifies now · can start a turn</T>
          )}
        </motion.span>
      )}
    </AnimatePresence>
  );
  const inlineReferences = {
    render: (kind: string, contextId: string) => {
      const threadId = targets.get(contextId);
      if (kind !== GROUP_MENTION_KIND || threadId === undefined) return null;
      return (
        <motion.span
          contentEditable={false}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={spring.fast}
          className={cn(
            "inline rounded bg-foreground/5 box-decoration-clone px-0.5 text-xs font-medium wrap-anywhere",
            senderTone(threadId),
          )}
        >
          {threadId === null ? "@all" : `@${names.get(threadId) ?? threadId}`}
        </motion.span>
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
            <ComposerBanner.Dock>
              <ComposerBanner.Column>
                <ComposerBanner.Drawer>
                  {(reply || member) && (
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
                  )}
                </ComposerBanner.Drawer>
              </ComposerBanner.Column>
            </ComposerBanner.Dock>
            <ComposerSurface.Frame>
              <ComposerSurface.Panel>
                <ComposerSurface.Body ref={setAnchor}>
                  <AnimatePresence initial={false}>
                    {hasImages && (
                      <div key="media" inert={busy}>
                        <ComposerAttachmentMediaRow
                          images={images}
                          preparingImages={preparing}
                          supportsAttachmentUploads
                          environmentId={environmentId}
                          canOperateThread={!busy}
                          onExpandImage={setPreview}
                          onRemoveImage={removeImage}
                        />
                      </div>
                    )}
                  </AnimatePresence>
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
                        if (
                          changed &&
                          canCreate &&
                          !drafts.getState()[key]?.preparing.length &&
                          /^\/member\s/iu.test(value)
                        ) {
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
                      onPaste={paste}
                    />
                  </ComposerInlineReferences>
                </ComposerSurface.Body>
                <ComposerPromptLengthValidation
                  message={lengthWarning ?? error ?? draft.imageError ?? null}
                />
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
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
