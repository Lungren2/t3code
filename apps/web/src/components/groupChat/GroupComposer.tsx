import { useRef } from "react";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  GROUP_CHAT_MESSAGE_MAX_CHARS,
  GROUP_CHAT_MAX_INLINE_MENTIONS,
  type GroupChatEditPreview,
  type GroupChatRoom,
  type GroupChatInput,
  type GroupChatMessage,
  groupChatKey,
  groupPinStatus,
} from "@t3tools/contracts/groupChat";
import { type ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isInsideMarkdownCode } from "@t3tools/shared/composerContextReferences";
import { T, useGT, useMessages } from "gt-react";
import { SquarePenIcon, XIcon } from "lucide-react";
import { Button } from "../ui/button";
import { readLocalApi } from "../../localApi";
import { GroupPicture } from "./GroupPicture";
import { AnimatePresence, motion } from "motion/react";
import { spring } from "~/lib/springs";
import { useEffect, useId, useState, type ClipboardEvent, type RefObject } from "react";
import { create } from "zustand";
import type { ComposerImageAttachment } from "../../composerDraftStore";
import { useAssetUrls } from "../../assets/assetUrls";
import { isImageAttachment } from "../../types";
import {
  getUploadedAttachments,
  releaseDraftAttachment,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import {
  ComposerAttachmentMediaRow,
  ComposerQueuedAttachmentRow,
} from "../chat/ComposerAttachmentStrip";
import { composerImageDedupKey } from "../chat/composerAttachmentFiles";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import type { PreparingComposerImage } from "../chat/preparingComposerImages";
import { composerImageAttachment, prepareComposerImage } from "../chat/useComposerAttachmentIntake";
import { groupImagePaste } from "./groupImagePaste";
import { GroupVoiceRecorder } from "./GroupVoiceRecorder";
import { usePauseGroupVoice } from "./GroupVoicePlayer";
import { readAudioChoice } from "../../speech/voiceConsent";
import { useStableCallback } from "../../hooks/useStableCallback";
import { prepareGroupVoice } from "./prepareGroupVoice";
import { groupMessageCaption } from "./groupMessageCaption";
import { cn, randomUUID } from "../../lib/utils";
import { senderTone } from "./GroupAvatar";
import {
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
  detectComposerTrigger,
} from "../../composer-logic";
import { useClientSettings } from "../../hooks/useSettings";
import {
  useHasSoftwareKeyboard,
  useSoftwareKeyboardOpen,
} from "../../hooks/useSoftwareKeyboardOpen";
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
import {
  createComposerMenuHighlight,
  resolveComposerMenuActiveItemId,
  useComposerMenuActiveItemId,
} from "../chat/composerMenuHighlight";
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
  MemberRecipient,
  MemberModel,
  availableMember,
} from "./NewGroupMember";
import { ReplyPreview } from "./ReplyPreview";
import { GroupEditConfirmation } from "./GroupEditConfirmation";
import { toastManager } from "../ui/toast";
import {
  type GroupEffort,
  parseGroupReasoning,
  reasoningCommand,
  reasoningLevels,
} from "./groupReasoning";
import {
  GROUP_MENTION_KIND,
  editableGroupMessage,
  insertGroupMention,
  resolveGroupMentions,
  type MentionTargets,
} from "./inlineMentions";

interface Draft {
  text: string;
  targets: MentionTargets;
  images: readonly ComposerImageAttachment[];
  preparing: readonly PreparingComposerImage[];
  editing?: { message: GroupChatMessage; initialText: string };
  retained?: readonly ChatImageAttachment[];
  imageError?: string | null;
  member?: MemberDraft | undefined;
  reply?: { room: GroupChatRoom; message: GroupChatMessage } | undefined;
}
const blank: Draft = { text: "", targets: new Map(), images: [], preparing: [] };
const voicePostIds = new WeakMap<File, string>();
const useGroupDrafts = create<Record<string, Draft | undefined>>(() => ({}));

function releaseImage(image: ComposerImageAttachment) {
  releaseDraftAttachment(image);
  URL.revokeObjectURL(image.previewUrl);
}

async function prepareImages(key: string, pending: readonly PreparingComposerImage[]) {
  for (const item of pending) {
    if (!useGroupDrafts.getState()[key]?.preparing.includes(item)) continue;
    const result = await prepareComposerImage(item.file);
    const current = useGroupDrafts.getState()[key];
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
    useGroupDrafts.setState({ [key]: next });
  }
}
function draftKey(environmentId: EnvironmentId, room: GroupChatRoom) {
  return JSON.stringify([environmentId, groupChatKey(room)]);
}
// Keep the ordinary draft (including uploads in flight) intact through edit, cancel and send.
function editKey(environmentId: EnvironmentId, room: GroupChatRoom) {
  return draftKey(environmentId, room) + ":edit";
}
export function useEditingGroupMessage(environmentId: EnvironmentId, room: GroupChatRoom) {
  return useGroupDrafts((s) => !!s[editKey(environmentId, room)]?.editing);
}
export function editIn(
  environmentId: EnvironmentId,
  room: GroupChatRoom,
  message: GroupChatMessage,
  names: ReadonlyMap<ThreadId, string>,
) {
  const key = editKey(environmentId, room);
  if (message.forwarded || message.author.threadId !== null || useGroupDrafts.getState()[key])
    return;
  const restored = editableGroupMessage(message, names);
  useGroupDrafts.setState({
    [key]: {
      ...blank,
      ...restored,
      editing: { message, initialText: restored.text },
      retained: message.attachments ?? [],
    },
  });
}
export function replyIn(environmentId: EnvironmentId, room: GroupChatRoom, reply: Draft["reply"]) {
  const key = draftKey(environmentId, room);
  useGroupDrafts.setState((s) => {
    const draft = s[key] ?? blank;
    return {
      [key]: { ...draft, text: draft.member?.returnText ?? draft.text, member: undefined, reply },
    };
  });
}

export function GroupComposer({
  shortcut,
  environmentId,
  room,
  names,
  send,
  voiceNotes = false,
  applyReasoning,
  previewEdit,
  members,
  pinned,
  editorRef,
}: {
  shortcut?: { source: string; initialText: string; close: () => void };
  environmentId: EnvironmentId;
  room: GroupChatRoom;
  names: ReadonlyMap<ThreadId, string>;
  members: readonly EnvironmentThreadShell[];
  pinned?: EnvironmentThreadShell | undefined;
  editorRef: RefObject<ComposerPromptEditorHandle | null>;
  send: (action: GroupChatInput["action"]) => Promise<void>;
  voiceNotes?: boolean;
  applyReasoning?: (level: GroupEffort) => Promise<void>;
  previewEdit?: (id: string) => Promise<GroupChatEditPreview>;
}) {
  const gt = useGT(),
    m = useMessages();
  const { resolvedTheme } = useTheme();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const sendShortcut = useClientSettings((s) => s.sendShortcut);
  const richText = useClientSettings((s) => s.composerRichTextEnabled);
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const editingRoom = useEditingGroupMessage(environmentId, room);
  const fromThread = !!shortcut;
  const inEdit = !shortcut && editingRoom;
  const key = shortcut
    ? JSON.stringify(["shortcut", shortcut.source, draftKey(environmentId, room)])
    : inEdit
      ? editKey(environmentId, room)
      : draftKey(environmentId, room);
  const [initial] = useState(() => (shortcut ? { ...blank, text: shortcut.initialText } : blank));
  const draft = useGroupDrafts((s) => s[key] ?? initial);
  const { reply, text, targets, member, images, preparing, editing, retained = [] } = draft;
  const retainedUrls = useAssetUrls(
    environmentId,
    retained.map(({ id }) => ({ _tag: "attachment", attachmentId: id })),
  );
  const [confirmation, setConfirmation] = useState<{
    preview: GroupChatEditPreview;
    action: Extract<GroupChatInput["action"], { type: "post" }>;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Move focus from the message menu to the newly loaded editor after Tiptap switches drafts.
  useEffect(() => {
    if (inEdit || fromThread) editorRef.current?.focusAtEnd();
  }, [inEdit, editorRef, fromThread]);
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
  const group = "groupId" in room ? members[0]?.group : null;
  const canSetReasoning = !!group && !editing && !member && !!applyReasoning;
  const reasoning = canSetReasoning ? parseGroupReasoning(text.trim()) : null;
  // Mention spans are relative to the visible message, never the local command.
  const post = resolveGroupMentions(reasoning?.text ?? text.trim(), targets, names);
  const hasMentions = post.inlineMentions.length > 0;
  const [busy, setBusy] = useState(false);
  const [recordingChoice, setRecordingChoice] = useState<
    ReturnType<typeof readAudioChoice> | undefined
  >();
  const recording = recordingChoice !== undefined;
  const pausePlayback = usePauseGroupVoice();
  const setRecording = useStableCallback((active: boolean) => {
    if (active) pausePlayback();
    setRecordingChoice(active ? readAudioChoice() : undefined);
  });
  const [error, setError] = useState<string | null>(null);
  const [highlight] = useState(createComposerMenuHighlight);
  const groupFormRef = useRef<HTMLFormElement>(null);
  const [dismissed, setDismissed] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const broadcastCount = members.filter(
    (t) => !t.settledAt && t.settledOverride !== "settled",
  ).length;
  const guide =
    member && pinned && pinned.id !== member.existing && availableMember(pinned) ? pinned : null;
  const template = member && members.find((t) => t.id === (member.existing ?? member.source));
  const memberError = !member
    ? null
    : !template
      ? member.existing
        ? gt`This member left the group. Choose another member.`
        : gt`Choose a project for the new member.`
      : member.existing && !availableMember(template)
        ? gt`${{ name: template.dmName ?? template.title }} is unavailable. Wait or choose someone else.`
        : null;
  const canCreate =
    !shortcut &&
    !!group &&
    !editing &&
    !member &&
    !reply &&
    !hasMentions &&
    !hasImages &&
    !recording;
  const listId = useId();
  const position = Math.min(cursor ?? text.length, text.length);
  const lengthWarning = getComposerLengthWarning(post.text.length, GROUP_CHAT_MESSAGE_MAX_CHARS, m);
  const canSend =
    !busy &&
    !recording &&
    !lengthWarning &&
    preparing.length === 0 &&
    uploaded &&
    (!!reasoning ||
      !!post.text ||
      !!editing?.message.voice ||
      images.length > 0 ||
      retained.length > 0) &&
    (!editing ||
      (!!previewEdit &&
        (text.trim() !== editing.initialText.trim() ||
          images.length > 0 ||
          retained.length !== (editing.message.attachments?.length ?? 0)))) &&
    (!member || (!!group && !memberError));
  const prefix = text.slice(0, position);
  const slash =
    canSetReasoning && !dismissed && position === text.length && /^\/\S*$/u.test(text)
      ? text.toLowerCase()
      : null;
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
      description: gt`Notify everyone (${{ count: broadcastCount }})`,
    });
  }
  if (command)
    items.push({
      id: "/member",
      type: "action",
      label: "/member",
      description: gt`Give someone a responsibility`,
    });
  if (slash && !reasoning?.level) {
    if (reasoningCommand.startsWith(slash)) {
      items.push({
        id: reasoningCommand,
        type: "action",
        label: reasoningCommand,
        description: gt`Set reasoning for everyone`,
      });
    } else if (slash.startsWith(reasoningCommand + ":")) {
      const search = slash.slice(reasoningCommand.length + 1);
      for (const [alias, level] of reasoningLevels) {
        if (!alias.startsWith(search) && !level.startsWith(search)) continue;
        const id = reasoningCommand + ":" + alias;
        items.push({ id, type: "action", label: id, description: alias === level ? "" : level });
      }
    }
  }
  const searchKey = items.length
    ? `${key}:${position}:${match?.[0] ?? slash ?? command?.query}`
    : null;
  const activeItemId = useComposerMenuActiveItemId(highlight, items, searchKey);
  // A key can follow a pointer move before React renders the new highlight.
  const readActiveItem = () => {
    const id = resolveComposerMenuActiveItemId({
      items,
      currentSearchKey: searchKey,
      ...highlight.getState(),
    });
    return items.find((item) => item.id === id);
  };

  const edit = (change: Partial<Draft>) => {
    highlight.clear();
    setDismissed(false);
    setError(null);
    useGroupDrafts.setState((state) => ({ [key]: { ...(state[key] ?? initial), ...change } }));
  };
  const paste = (event: ClipboardEvent<HTMLElement>) => {
    const current = useGroupDrafts.getState()[key] ?? blank;
    if (busy || recording || current.member) return;
    const result = groupImagePaste(
      event,
      current.images.length + current.preparing.length + (current.retained?.length ?? 0),
    );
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
    const start = source.lastIndexOf("@", end - 1);
    const contextId = randomUUID();
    const label = threadId === null ? "@all" : `@${names.get(threadId) ?? threadId}`;
    const inserted = insertGroupMention(source, start, end, contextId, label);
    edit({ text: inserted.text, targets: new Map(targets).set(contextId, threadId) });
    setCursor(inserted.cursor);
    editorRef.current?.focus();
  };
  const select = (item: ComposerCommandItem) => {
    if (item.type === "action" && slash && item.id.startsWith(reasoningCommand)) {
      const value = item.id + (item.id === reasoningCommand ? ":" : " ");
      edit({ text: value });
      setCursor(value.length);
      editorRef.current?.focus();
      return;
    }
    if (item.type === "action" && item.id === "/member" && command) {
      beginMember(text.slice(command.rangeEnd).trimStart(), "");
      return;
    }
    if (!match || (item.type !== "thread" && item.type !== "action")) return;
    mention(text, position, item.type === "thread" ? item.thread.threadId : null);
  };
  const clear = (sent: Draft) => {
    for (const image of sent.images) releaseImage(image);
    const current = useGroupDrafts.getState()[key];
    if (current !== sent) {
      if (current && sent.images.length) {
        useGroupDrafts.setState({
          [key]: {
            ...current,
            images: current.images.filter((image) => !sent.images.includes(image)),
          },
        });
      }
      return;
    }
    useGroupDrafts.setState({ [key]: undefined });
    setCursor(null);
    highlight.clear();
    setDismissed(false);
  };
  const cancelEdit = () => {
    if (!editing || busy) return;
    setError(null);
    setConfirmation(null);
    clear(draft);
  };
  const confirmEdit = async () => {
    if (!confirmation || busy || !editing) return;
    setBusy(true);
    try {
      await send(confirmation.action);
      clear(draft);
    } catch (cause) {
      setError(thrownErrorMessage(cause, m) ?? gt`Message not sent.`);
    }
    setBusy(false);
    setConfirmation(null);
  };
  const expectedPin =
    group && !reply && !editing && !hasMentions
      ? {
          expectedPin:
            pinned && !pinned.settledAt && pinned.settledOverride !== "settled" && !pinned.snoozedAt
              ? pinned.id
              : null,
        }
      : {};
  const sendVoice = async (file: File, durationMs: number, peaks: readonly number[]) => {
    setBusy(true);
    setError(null);
    const postVoice = async () => {
      const current = readAudioChoice();
      if (
        recordingChoice !== current &&
        (!recordingChoice ||
          recordingChoice === "off" ||
          !current ||
          current === "off" ||
          recordingChoice.id !== current.id)
      ) {
        throw new Error(gt`The voice destination changed. Record a new voice note.`);
      }
      const voice = await prepareGroupVoice(environmentId, file, durationMs, peaks);
      if (
        voice.transcript.length + (post.text ? post.text.length + 1 : 0) >
        GROUP_CHAT_MESSAGE_MAX_CHARS
      ) {
        throw new Error(
          gt`The voice note and caption are too long. Shorten the caption or record a shorter note.`,
        );
      }
      const id = voicePostIds.get(file) ?? randomUUID();
      voicePostIds.set(file, id);
      await send({
        type: "post",
        id,
        ...expectedPin,
        voice,
        text: post.text,
        mentions: post.all ? "all" : [...post.recipients],
        ...(hasMentions ? { inlineMentions: post.inlineMentions } : {}),
        ...(reply ? { reply: { id: reply.message.id, room: reply.room } } : {}),
      });
      clear(draft);
    };
    await postVoice().finally(() => setBusy(false));
  };
  const submit = async () => {
    if (!canSend || confirmation) return;
    const active = readActiveItem();
    if (active) {
      select(active);
      return;
    }
    if (!shortcut && !editing && !member && group && /^\/member(?:\s|$)/iu.test(text)) {
      if (canCreate) beginMember(text.slice(7).trimStart(), "");
      else setError(gt`Clear the reply, images and mentions before using /member.`);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await settlePromise(async () => {
      if (shortcut && group && post.all) {
        const api = readLocalApi();
        if (
          !api ||
          !(await api.dialogs.confirm(
            group.name + " · " + gt`Notify everyone (${{ count: broadcastCount }})` + "?",
          ))
        )
          return;
      }
      if (member) {
        if (!template || !group) return;
        await send({
          type: "introduce",
          id: member.messageId,
          threadId: member.existing ?? member.threadId,
          text: text.trim(),
          guideId: guide?.id ?? null,
          ...(member.existing
            ? {}
            : {
                create: {
                  source: template.id,
                  modelSelection: member.modelSelection,
                  runtimeMode: member.runtimeMode,
                },
              }),
        });
      } else {
        const uploadedImages = getUploadedAttachments({ environmentId, images });
        if (!uploadedImages) return;
        const attachments = [...retained, ...uploadedImages.filter(isImageAttachment)];
        if (reasoning && applyReasoning) {
          if (!reasoning.level) {
            setError(gt`Choose a reasoning level after /set-reasoning:`);
            return;
          }
          if (!members.length || names.size !== members.length) {
            setError(gt`The group changed. Try again.`);
            return;
          }
          await applyReasoning(reasoning.level);
          toastManager.add({
            type: "success",
            title: gt`Group reasoning: ${{ level: reasoning.level }}`,
          });
          if (!post.text && !attachments.length) {
            clear(draft);
            return;
          }
        }
        const action: Extract<GroupChatInput["action"], { type: "post" }> = {
          type: "post",
          id: randomUUID(),
          ...expectedPin,
          text: post.text,
          ...(attachments.length ? { attachments } : {}),
          mentions: post.all ? "all" : [...post.recipients],
          ...(hasMentions ? { inlineMentions: post.inlineMentions } : {}),
          ...(reply ? { reply: { id: reply.message.id, room: reply.room } } : {}),
        };
        if (editing) {
          if (!previewEdit) return;
          const id = editing.message.id;
          const impact = await previewEdit(id);
          setConfirmation({
            preview: impact,
            action: { ...action, edit: { id, token: impact.token } },
          });
          return;
        }
        await send(action);
      }
      clear(draft);
    });
    if (result._tag === "Failure") {
      setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Message not sent.`);
    }
    setBusy(false);
    editorRef.current?.focus();
  };
  const commandKey = (key: string, event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return false;
    const active = readActiveItem();
    if (active) {
      if (key === "Escape") {
        setDismissed(true);
        return true;
      }
      if (key === "ArrowUp" || key === "ArrowDown") {
        const next =
          (items.indexOf(active) + (key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
        highlight.setState({
          highlightedItemId: items[next]!.id,
          highlightedSearchKey: searchKey,
        });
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
    if (shortcut && key === "Escape" && !busy) {
      shortcut.close();
      return true;
    }
    if (editing && key === "Escape") {
      cancelEdit();
      return true;
    }
    if (
      composerSubmissionIntentForKey({
        event,
        keybindings,
        context: {},
        isSoftwareKeyboardOpen,
        hasSoftwareKeyboard,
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
  const replyId = reply?.message.author.threadId ?? editing?.message.reply?.author.threadId;
  const recipient = replyId
    ? members.find((t) => t.id === replyId && !t.settledAt && t.settledOverride !== "settled")
    : !reply && !editing
      ? pinned
      : undefined;
  const address = () => {
    if (post.all) return gt`Notify everyone (${{ count: broadcastCount }})`;
    if (hasMentions) {
      const namesList = Array.from(post.recipients, (id) => names.get(id) ?? id).join(", ");
      return gt`Notify ${{ names: namesList }}`;
    }
    if (!recipient) return gt`Post only`;
    const name = recipient.dmName ?? recipient.title;
    if (!replyId) {
      const status = groupPinStatus({
        ...recipient,
        activeRunId: recipient.runtime?.activeRunId,
        status: recipient.runtime?.status,
        pendingRuntimeRequest: recipient.hasPendingApprovals || recipient.hasPendingUserInput,
      });
      if (recipient.snoozedAt) return gt`Post only`;
      if (status === "settled") return gt`${{ name }} is settled · post only`;
    }
    return gt`Notify ${{ names: name }}`;
  };
  const routing =
    reasoning?.level && !post.text && !hasImages
      ? gt`Group reasoning: ${{ level: reasoning.level }}`
      : !member && (hasMentions || (group && !command))
        ? address()
        : null;
  const memberSource =
    member && !member.existing ? (
      <MemberSource draft={member} busy={busy} members={members} change={changeMember} />
    ) : (
      <AnimatePresence initial={false} mode="popLayout">
        {routing && (
          <motion.span
            key={post.inlineMentions.length}
            title={routing}
            className="inline-block max-w-[min(40vw,18rem)] truncate text-xs text-muted-foreground"
            initial={{ opacity: 0, y: 2 }}
            animate={{ opacity: 1, y: 0 }}
            transition={spring.fast}
            exit={{ opacity: 0, y: -2, transition: spring.fast.exit }}
          >
            {routing}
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
    member && template && !member.existing ? (
      <MemberModel draft={member} busy={busy} template={template} change={changeMember} />
    ) : canCreate ? (
      <ComposerControl
        title={gt`Give someone a responsibility`}
        aria-label={gt`Give someone a responsibility`}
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
  const form = (
    <ComposerSurface.Form
      ref={groupFormRef}
      id={shortcut ? undefined : "group-message"}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <ComposerBanner.Dock>
        <ComposerBanner.Column>
          <ComposerBanner.Drawer>
            {(reply || member || editing) && (
              <ComposerBanner.Root variant="info">
                <ComposerBanner.Row>
                  {(member || editing) && (
                    <ComposerBanner.Icon>
                      <SquarePenIcon />
                    </ComposerBanner.Icon>
                  )}
                  <ComposerBanner.Content>
                    {editing ? (
                      <>
                        <strong>
                          <T>Edit from here</T>
                        </strong>
                        <ComposerBanner.Separator />
                        <span className="truncate" dir="auto">
                          {editing.message.voice
                            ? groupMessageCaption(editing.message) || gt`Voice note`
                            : editing.message.text}
                        </span>
                      </>
                    ) : member ? (
                      <span
                        className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
                        aria-live="polite"
                      >
                        <MemberRecipient
                          draft={member}
                          busy={busy}
                          members={members}
                          change={changeMember}
                        />
                        <span className="min-w-0 whitespace-normal wrap-anywhere">
                          {group && gt`Visible to ${{ group: group.name }}`}
                          {!memberError && (
                            <>
                              <ComposerBanner.Separator />
                              {guide
                                ? gt`Ask ${{ name: guide.dmName ?? guide.title }} for an introduction`
                                : gt`Send directly`}
                            </>
                          )}
                        </span>
                      </span>
                    ) : (
                      reply && (
                        <span data-reply-preview="">
                          <ReplyPreview
                            message={reply.message}
                            names={names}
                            image={reply.message.attachments?.[0]}
                            environmentId={environmentId}
                          />
                        </span>
                      )
                    )}
                  </ComposerBanner.Content>
                  <ComposerBanner.Actions>
                    <ComposerBanner.Dismiss
                      type="button"
                      aria-label={member || editing ? gt`Cancel` : gt`Cancel reply`}
                      disabled={busy}
                      onClick={
                        editing
                          ? cancelEdit
                          : member
                            ? cancelMember
                            : () => edit({ reply: undefined })
                      }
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
              {retained.length > 0 && (
                <div key="existing" inert={busy}>
                  <ComposerQueuedAttachmentRow
                    environmentId={environmentId}
                    onOpen={() => {}}
                    attachments={retained.map((attachment, index) => ({
                      attachment,
                      url: retainedUrls[index] ?? null,
                    }))}
                    onRemove={(id) =>
                      edit({ retained: retained.filter((image) => image.id !== id) })
                    }
                  />
                </div>
              )}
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
                composerFormRef={groupFormRef}
                onDismiss={() => setDismissed(true)}
                listId={listId}
                listLabel={command || slash ? gt`Commands` : gt`Mention a thread to notify it now`}
                items={items}
                resolvedTheme={resolvedTheme}
                isLoading={false}
                triggerKind={command || slash ? "slash-command" : null}
                highlight={highlight}
                searchKey={searchKey}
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
                disabled={busy || recording}
                ariaLabel={member ? gt`Responsibility` : gt`Message`}
                placeholder={
                  member
                    ? gt`What should they do first?`
                    : group
                      ? gt`Message`
                      : gt`Message · @ to notify`
                }
                suggestionListId={listId}
                activeSuggestionId={
                  activeItemId === null
                    ? undefined
                    : composerSuggestionOptionId(listId, activeItemId)
                }
                onChange={(value, _cursor, expanded, _adjacent, _ids, changed) => {
                  if (
                    changed &&
                    canCreate &&
                    !useGroupDrafts.getState()[key]?.preparing.length &&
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
            message={lengthWarning ?? error ?? memberError ?? draft.imageError ?? null}
          />
          <ComposerSurface.Footer
            leading={
              shortcut && group ? (
                <div className="flex items-center gap-2">
                  <span className="size-6 shrink-0">
                    <GroupPicture id={group.id} name={group.name} fill />
                  </span>
                  <span className="max-w-[28vw] truncate text-xs font-medium">{group.name}</span>
                  {memberSource}
                </div>
              ) : (
                memberSource
              )
            }
            controls={
              <>
                {controls}
                {shortcut && (
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    disabled={busy}
                    aria-label={gt`Cancel`}
                    onClick={shortcut.close}
                  >
                    <XIcon />
                  </Button>
                )}
                {recordingChoice &&
                  recordingChoice !== "off" &&
                  recordingChoice.destination.kind === "cloud" &&
                  recordingChoice.destination.provider === "openai" && (
                    <span className="shrink-0 text-xs text-muted-foreground">OpenAI</span>
                  )}
                {voiceNotes && !editing && !member && !reasoning && !hasImages && (
                  <GroupVoiceRecorder
                    disabled={busy || !!lengthWarning}
                    onActiveChange={setRecording}
                    onSend={sendVoice}
                  />
                )}
              </>
            }
          >
            {!recording && (
              <ComposerSendButton
                label={
                  editing
                    ? gt`Edit from here`
                    : member
                      ? member.existing
                        ? gt`Share responsibility change`
                        : gt`Share and add member`
                      : gt`Send message`
                }
                busy={busy}
                disabled={!canSend}
              />
            )}
          </ComposerSurface.Footer>
        </ComposerSurface.Panel>
      </ComposerSurface.Frame>
    </ComposerSurface.Form>
  );
  const composer = shortcut ? (
    form
  ) : (
    <div className="chat-composer-lane w-full shrink-0 pt-2">
      <ComposerSurface.Shell>
        <ComposerSurface.Host>{form}</ComposerSurface.Host>
      </ComposerSurface.Shell>
      <ComposerSurface.BottomInset />
    </div>
  );
  return (
    <>
      {composer}
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
      <GroupEditConfirmation
        preview={confirmation?.preview ?? null}
        busy={busy}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => void confirmEdit()}
      />
    </>
  );
}
