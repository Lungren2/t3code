import { type ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import { type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type GroupChatMessage, type GroupChatRoom } from "@t3tools/contracts/groupChat";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { FavoriteStar } from "./FavoriteStar";
import { GroupAvatar, MessagePortrait, senderTone } from "./GroupAvatar";
import { useAssetUrls } from "../../assets/assetUrls";
import { AttachmentImage } from "../media/AttachmentImage";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { useGroupName } from "./GroupProfile";
import { GroupSender } from "./GroupSender";
import { ReplyPreview } from "./ReplyPreview";
import { groupMessageCaption } from "./groupMessageCaption";
import { VoiceNote, VoiceNoteLabel } from "./VoiceNote";
import { useChatCommand } from "./useGroupChat";
import { GROUP_MENTION_KIND, groupMentionMarkdown } from "./inlineMentions";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { ProposedPlanCard } from "../chat/ProposedPlanCard";
import { ConversationMarkdown } from "../chat/ConversationMarkdown";
import {
  CONVERSATION_COLUMN,
  MessageTail,
  conversationBubbleClass,
  MESSAGE_ACTIONS_CLASS,
  MESSAGE_TIME_CLASS,
  TimelineRowTimestamp,
} from "../chat/TimelineRowParts";
import { useClientSettings } from "../../hooks/useSettings";
import { useGT, T } from "gt-react";
import {
  ForwardIcon,
  PencilIcon,
  ReplyIcon,
  SmilePlusIcon,
  ChevronDownIcon,
  LockKeyholeIcon,
  ArrowUpRightIcon,
  MessagesSquareIcon,
  XIcon,
} from "lucide-react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { Suspense, use, useState } from "react";
import { spring } from "~/lib/springs";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { Popover, PopoverClose, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";

const mentionClass = "text-xs font-medium wrap-anywhere";

// Native buttons form an unbreakable inline box, leaving a long tag on its own line.
function ThreadMention({
  id,
  text,
  onOpen,
}: {
  id: ThreadId;
  text: string;
  onOpen: (id: ThreadId) => void;
}) {
  const prefix = text.split(" ", 1)[0]!;
  return (
    <span
      role="button"
      tabIndex={0}
      className={cn(
        "cursor-pointer underline decoration-current/60 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-current",
        mentionClass,
        senderTone(id),
      )}
      onClick={() => onOpen(id)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (!event.repeat) onOpen(id);
      }}
      data-markdown-copy={text}
    >
      <span className="inline-block max-w-full">{prefix}</span>
      {text.slice(prefix.length)}
    </span>
  );
}

export function GroupImages({
  attachments,
  environmentId,
}: {
  attachments: readonly ChatImageAttachment[];
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const urls = useAssetUrls(
    environmentId,
    attachments.map(({ id }) => ({ _tag: "attachment", attachmentId: id })),
  );
  const images = attachments.map((image, index) => ({ ...image, previewUrl: urls[index] ?? "" }));
  const single = images.length === 1;
  return (
    <div
      data-group-images=""
      className={cn("mb-1 grid max-w-full gap-1", single ? "w-fit" : "w-80 grid-cols-2")}
    >
      {images.map((image) =>
        image.previewUrl ? (
          <button
            key={image.id}
            type="button"
            aria-label={gt`Preview ${{ label: image.name }}`}
            className="block min-w-0 cursor-zoom-in overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:outline-group-ink"
            onClick={() => setPreview(buildExpandedImagePreview(images, image.id))}
          >
            <AttachmentImage
              src={image.previewUrl}
              alt={image.name}
              name={image.name}
              mimeType={image.mimeType}
              decoding="async"
              loading="lazy"
              className={
                single
                  ? "block max-h-96 max-w-full object-contain"
                  : "aspect-4/3 w-full object-cover"
              }
            />
          </button>
        ) : (
          <span key={image.id} className="truncate rounded-xl bg-group-ink/10 px-3 py-2 text-xs">
            {image.name}
          </span>
        ),
      )}
      {preview && <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

export function useOriginalRead(environmentId: EnvironmentId, groupId: string) {
  const run = useChatCommand(environmentId);
  // Resolve the exact group posts, never a quote's source or a forwarded inbox reference.
  const read = (messageId: string) =>
    run({ room: { groupId }, action: { type: "read", messageId } }).then(
      ({ messages, followUps = [] }) => {
        const message = messages.find((post) => post.id === messageId);
        return message && { message, followUps };
      },
      () => undefined,
    );
  return read;
}

export type OriginalRead = Promise<
  { message: GroupChatMessage; followUps: readonly GroupChatMessage[] } | undefined
>;

export function OriginalMessage({
  showOutput = false,
  environmentId,
  result,
  retry,
}: {
  environmentId: EnvironmentId;
  showOutput?: boolean;
  result: OriginalRead;
  retry: () => void;
}) {
  const original = use(result);
  const gt = useGT();
  const name = useGroupName();
  if (!original) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
        <T>Original message unavailable.</T>
        <Button variant="ghost" size="sm" onClick={retry}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }
  const { message, followUps } = original;
  const latest = followUps.at(-1);
  return (
    <>
      <ExamplePost environmentId={environmentId} message={message} />
      {showOutput && <GroupOutput environmentId={environmentId} message={message} />}
      {latest && (
        <Collapsible className="mt-2">
          <CollapsibleTrigger className="group/later block w-full rounded-lg px-2.5 py-2 text-start text-xs hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
            <span className="flex items-center gap-1.5 font-medium">
              <T>Later in the discussion</T>
              <span className="ms-auto tabular-nums text-muted-foreground">{followUps.length}</span>
              <ChevronDownIcon className="size-3.5 shrink-0 group-data-panel-open/later:rotate-180" />
            </span>
            <span
              className="mt-1 line-clamp-2 text-muted-foreground wrap-anywhere group-data-panel-open/later:hidden"
              dir="auto"
            >
              <bdi className="font-medium">
                {latest.author.threadId ? latest.author.title : name}
              </bdi>
              {": "}
              {latest.voice ? (
                <VoiceNoteLabel durationMs={latest.voice.durationMs} />
              ) : latest.imageOnly ? (
                gt`Attached images`
              ) : (
                latest.text
              )}
            </span>
          </CollapsibleTrigger>
          <CollapsiblePanel animate={false}>
            <ol className="divide-y px-2.5">
              {followUps.map((reply) => (
                <li key={reply.id} className="min-w-0 py-2">
                  <ExamplePost environmentId={environmentId} message={reply} followUp />
                </li>
              ))}
            </ol>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </>
  );
}

function ExamplePost({
  environmentId,
  message,
  followUp = false,
}: {
  environmentId: EnvironmentId;
  message: GroupChatMessage;
  followUp?: boolean;
}) {
  const gt = useGT();
  const name = useGroupName();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const caption = groupMessageCaption(message);
  return (
    <>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 text-xs">
        <span className="min-w-0 wrap-anywhere">
          <strong dir="auto">{message.author.threadId ? message.author.title : name}</strong>
          {followUp && message.reply && (
            <span className="ms-1 text-muted-foreground">
              {gt`replied to ${{ name: message.reply.author.threadId ? message.reply.author.title : name }}`}
            </span>
          )}
        </span>
        <TimelineRowTimestamp
          createdAt={new Date(message.at).toISOString()}
          timestampFormat={timestampFormat}
          alwaysVisible
        />
      </div>
      {message.forwarded && (
        <div className="mb-1 text-xs text-muted-foreground wrap-anywhere">
          {gt`Forwarded · ${{ author: message.forwarded.author.threadId ? message.forwarded.author.title : name }}`}
        </div>
      )}
      {message.attachments?.length ? (
        <GroupImages environmentId={environmentId} attachments={message.attachments} />
      ) : null}
      {message.voice && <VoiceNote voice={message.voice} />}
      {!message.imageOnly && caption && (
        <p className="text-sm whitespace-pre-wrap wrap-anywhere" dir="auto">
          {caption}
        </p>
      )}
    </>
  );
}

function IntroductionExamples({
  environmentId,
  groupId,
  ids,
}: {
  environmentId: EnvironmentId;
  groupId: string;
  ids: readonly string[];
}) {
  const gt = useGT();
  const read = useOriginalRead(environmentId, groupId);
  const [reads, setReads] = useState<OriginalRead[]>([]);
  const label = ids.length === 1 ? gt`Original message` : gt`Original messages`;
  return (
    <Popover
      onOpenChange={(open) => {
        if (open) setReads(ids.map(read));
      }}
      onOpenChangeComplete={(open) => {
        if (!open) setReads([]);
      }}
    >
      <PopoverTrigger
        render={<Button variant="ghost" size="compact" />}
        className="mt-1 max-w-full"
      >
        <MessagesSquareIcon className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
        {ids.length > 1 && <span className="tabular-nums">{ids.length}</span>}
      </PopoverTrigger>
      <PopoverPopup align="start" width="lg" padding="compact">
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>{label}</PopoverTitle>
          <PopoverClose
            render={<Button variant="ghost-muted" size="icon-sm" />}
            aria-label={gt`Close`}
          >
            <XIcon />
          </PopoverClose>
        </div>
        <ol className="max-h-[min(40dvh,24rem)] divide-y overflow-y-auto overscroll-contain">
          {reads.map((result, index) => (
            <li key={ids[index]} className="min-w-0 py-2">
              <Suspense
                fallback={
                  <span role="status" className="text-xs text-muted-foreground">
                    <T>Loading…</T>
                  </span>
                }
              >
                <OriginalMessage
                  environmentId={environmentId}
                  result={result}
                  retry={() => {
                    const next = read(ids[index]!);
                    setReads((current) => current.with(index, next));
                  }}
                />
              </Suspense>
            </li>
          ))}
        </ol>
      </PopoverPopup>
    </Popover>
  );
}

const quickEmoji = ["👍", "❤️", "😂", "😮", "🙏", "👀", "🎉", "✅", "🤔", "👎"];

function ReactionChip({
  emoji,
  people,
  selected,
  expanded,
  onToggle,
}: {
  emoji: string;
  people: string[];
  selected: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const present = useIsPresent();
  return (
    <motion.button
      type="button"
      inert={!present}
      onClick={onToggle}
      aria-expanded={expanded}
      aria-label={emoji + " " + people.join(", ")}
      initial={{ opacity: 0, scale: 0.55, y: 7 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={spring.slow}
      exit={{ opacity: 0, scale: 0.65, y: 4, transition: spring.slow.exit }}
      className={cn(
        "flex origin-top cursor-pointer items-center rounded-full border bg-popover px-2 text-sm leading-6 text-popover-foreground shadow-sm",
        selected && "border-info",
      )}
    >
      {emoji}
      <span aria-hidden className="grid tabular-nums">
        <AnimatePresence initial={false}>
          {people.length > 1 && (
            <motion.span
              key={people.length}
              className="col-start-1 row-start-1 ms-1"
              initial={{ opacity: 0, y: 3 }}
              animate={{ opacity: 1, y: 0 }}
              transition={spring.fast}
              exit={{ opacity: 0, y: -3, transition: spring.fast.exit }}
            >
              {people.length}
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </motion.button>
  );
}

export function ConversationMessage({
  environmentId,
  room,
  message,
  continued = false,
  quotedImage,
  sender,
  names,
  react,
  onReply,
  onEdit,
  onForward,
  onPrivate,
  onOpen,
  onJump,
  group,
}: {
  environmentId: EnvironmentId;
  room?: GroupChatRoom | undefined;
  message: GroupChatMessage;
  continued?: boolean;
  quotedImage?: ChatImageAttachment | undefined;
  sender: EnvironmentThreadShell | undefined;
  names: ReadonlyMap<ThreadId, string>;
  react: (emoji: string | null) => void;
  onReply: (() => void) | undefined;
  onEdit?: (() => void) | undefined;
  onForward: () => void;
  onOpen: (id: ThreadId) => void;
  onPrivate: (id: ThreadId) => void;
  onJump: (id: string) => void;
  group: boolean;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const [show, setShow] = useState(false);
  const mine = !message.author.threadId;
  const id = message.author.threadId;
  const name = useGroupName();
  const tone = senderTone(id);
  const display = (author: GroupChatMessage["author"]) =>
    author.threadId ? (names.get(author.threadId) ?? author.title) : name;
  const yours = message.reactions.find((r) => !r.author.threadId)?.emoji;
  const choose = (emoji: string) => {
    react(yours === emoji ? null : emoji);
    setShow(false);
  };
  const emojis = [...new Set(message.reactions.map((r) => r.emoji))];
  const spans = message.inlineMentions;
  const caption = groupMessageCaption(message);
  const inline = spans && spans.length > 0;
  const introduction = message.introduction;
  const photo = message.attachments?.length === 1 && !message.voice;
  const barePhoto =
    photo &&
    message.imageOnly &&
    !message.reply &&
    !message.forwarded &&
    !message.mentions.length &&
    !message.undelivered.length &&
    !message.output;
  const guide = message.routedToPin && names.get(message.routedToPin);
  return (
    <article
      tabIndex={-1}
      data-chat-message={message.id}
      data-outgoing={mine ? "" : undefined}
      data-continued={continued ? "" : undefined}
      className={cn(
        "group/msg @container/message relative flex w-full scroll-m-5 items-start gap-3 rounded-xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-group-ink",
        continued && "-mt-2.25",
        mine && "flex-row-reverse",
      )}
    >
      <MessagePortrait id={id} continued={continued} />
      <div
        className={cn(
          CONVERSATION_COLUMN,
          mine
            ? "origin-bottom-right items-end rtl:origin-bottom-left"
            : "origin-bottom-left items-start rtl:origin-bottom-right",
        )}
      >
        <div
          className={cn(
            conversationBubbleClass(mine),
            "max-w-full",
            emojis.length && "pb-3",
            !continued &&
              !barePhoto &&
              !(photo && mine) &&
              (mine ? "rounded-se-none" : "rounded-ss-none"),
            photo && "conversation-photo",
            photo && (mine || continued) && !message.reply && !message.forwarded && "pt-0",
            barePhoto && "bg-transparent shadow-none",
          )}
        >
          {!continued && !barePhoto && !(photo && mine) && <MessageTail mine={mine} />}
          <h3
            className={cn(
              "max-w-full truncate text-xs/5 font-semibold",
              tone,
              (mine || continued) && "sr-only",
              barePhoto && "w-fit rounded-xl bg-group-label px-2",
            )}
          >
            {continued ? (
              display(message.author)
            ) : sender ? (
              <GroupSender thread={sender} onOpen={onOpen} />
            ) : id ? (
              <button
                className="block min-h-6 max-w-full min-w-6 cursor-pointer truncate rounded-sm text-start hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current"
                onClick={() => onOpen(id)}
                aria-label={display(message.author)}
              >
                {display(message.author)}
              </button>
            ) : (
              <span className="block truncate text-end" dir="auto">
                {name}
              </span>
            )}
          </h3>
          {message.forwarded && (
            <div className="mb-1 flex items-center gap-1 text-xs italic opacity-90">
              <ForwardIcon className="size-3" />
              <span className="truncate">{gt`Forwarded · ${{ author: display(message.forwarded.author) }}`}</span>
            </div>
          )}
          {message.reply && (
            <button
              type="button"
              className="mb-1.5 block w-full min-w-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-group-ink"
              onClick={() => onJump(message.reply!.id)}
            >
              <ReplyPreview
                message={message.reply}
                names={names}
                image={quotedImage}
                environmentId={environmentId}
              />
            </button>
          )}
          {introduction && (
            <button
              type="button"
              disabled={!names.has(introduction.threadId)}
              onClick={() => onOpen(introduction.threadId)}
              className="flex max-w-full items-center gap-1.5 py-1 text-start text-xs font-medium enabled:cursor-pointer enabled:hover:underline"
            >
              <GroupAvatar id={introduction.threadId} badge />
              <span className="truncate">{gt`Introducing ${{ name: introduction.name }}`}</span>
            </button>
          )}
          {message.attachments && message.attachments.length > 0 && (
            <GroupImages environmentId={environmentId} attachments={message.attachments} />
          )}
          {message.voice && <VoiceNote voice={message.voice} messageId={message.id} />}
          <div className="conversation-caption flex min-w-0 flex-wrap items-end gap-x-2">
            <div className="min-w-0 max-w-full">
              {!inline && message.mentionAll && (
                <span className={cn("me-1", mentionClass, senderTone(null))}>@all</span>
              )}
              {!inline &&
                message.mentions.map((t) => (
                  <button
                    key={t}
                    className={cn(
                      "me-1 max-w-full cursor-pointer truncate align-bottom hover:underline",
                      mentionClass,
                      senderTone(t),
                    )}
                    onClick={() => onOpen(t)}
                  >
                    @{names.get(t) ?? t}
                  </button>
                ))}
              {caption && !message.imageOnly && (inline || !message.mentionOnly) && (
                <ConversationMarkdown
                  surface="room"
                  user={mine}
                  text={inline ? groupMentionMarkdown(caption, spans) : caption}
                  renderContextReference={
                    inline
                      ? ({ kind, contextId, label }) => {
                          const tag =
                            kind === GROUP_MENTION_KIND ? spans[Number(contextId)] : undefined;
                          if (!tag) return <span>{label}</span>;
                          const text = caption.slice(tag.start, tag.end);
                          const target = tag.threadId;
                          if (target === null)
                            return (
                              <span className={cn(mentionClass, senderTone(null))}>{text}</span>
                            );
                          return <ThreadMention id={target} text={text} onOpen={onOpen} />;
                        }
                      : undefined
                  }
                  lineBreaks
                />
              )}
              {group && room && "groupId" in room && message.exampleIds?.length ? (
                <IntroductionExamples
                  key={JSON.stringify([
                    environmentId,
                    room.groupId,
                    message.id,
                    message.exampleIds,
                  ])}
                  environmentId={environmentId}
                  groupId={room.groupId}
                  ids={message.exampleIds}
                />
              ) : null}
              {introduction && (
                <div className="clear-both pt-1 text-xs text-group-ink/80">
                  {introduction.status === "missed"
                    ? gt`Couldn’t start · try /member again`
                    : introduction.status === "independent"
                      ? gt`Started independently`
                      : introduction.status === "guided" && guide
                        ? gt`Introduced by ${{ name: guide }}`
                        : gt`Getting acquainted…`}
                </div>
              )}
              {message.undelivered.map((threadId) => {
                const reason = message.notificationFailures?.find(
                  (f) => f.threadId === threadId,
                )?.reason;
                if (message.notificationFailures && !reason) return null;
                const titles = names.get(threadId) ?? threadId;
                return (
                  <div
                    key={threadId}
                    className="clear-both flex flex-wrap items-center gap-x-2 pt-1 text-xs font-medium"
                  >
                    <span>{gt`Not notified: ${{ titles }}`}</span>
                    {reason === "permissions"
                      ? gt`Permission limit`
                      : reason === "duplicate"
                        ? gt`Already notified on this turn`
                        : reason === "unavailable"
                          ? gt`Unavailable`
                          : reason === "failed"
                            ? gt`Delivery failed`
                            : null}
                    {names.has(threadId) && (
                      <button
                        type="button"
                        className="cursor-pointer underline underline-offset-2"
                        onClick={() => onOpen(threadId)}
                      >{gt`Open thread`}</button>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              className={cn(
                "ms-auto flex shrink-0 items-center gap-1",
                barePhoto && "rounded-full bg-group-label px-2 py-1",
              )}
            >
              {group && id && <FavoriteStar id={message.id} indicator />}
              <TimelineRowTimestamp
                createdAt={new Date(message.at).toISOString()}
                timestampFormat={timestampFormat}
                className={MESSAGE_TIME_CLASS}
                alwaysVisible
                timeOnly
              />
            </div>
          </div>
          <div
            role="group"
            data-message-actions=""
            aria-label={gt`React, reply or forward`}
            className={cn(
              "absolute top-1/2 -translate-y-1/2 px-1 transition-[opacity,scale] duration-(--spring-fast-exit) ease-out motion-reduce:transition-opacity",
              "pointer-fine:pointer-events-none pointer-fine:opacity-0 pointer-fine:motion-safe:scale-95",
              "group-hover/msg:pointer-events-auto group-hover/msg:scale-100 group-hover/msg:opacity-100 group-hover/msg:spring-fast",
              "focus-within:pointer-events-auto focus-within:scale-100 focus-within:opacity-100 focus-within:spring-fast",
              "has-data-[popup-open]:pointer-events-auto has-data-[popup-open]:scale-100 has-data-[popup-open]:opacity-100 has-data-[popup-open]:spring-fast",
              mine
                ? "end-full origin-right rtl:origin-left"
                : "start-full origin-left rtl:origin-right",
            )}
          >
            <div className={cn(MESSAGE_ACTIONS_CLASS, mine && "flex-row-reverse")}>
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`More actions for ${{ name: display(message.author) }}`}
                    />
                  }
                >
                  <ChevronDownIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  {mine && !message.forwarded && !introduction && onEdit && (
                    <MenuItem onClick={onEdit}>
                      <PencilIcon />
                      <T>Edit from here</T>
                    </MenuItem>
                  )}
                  {group && id && <FavoriteStar id={message.id} menu />}
                  <MenuItem disabled={!onReply} onClick={onReply}>
                    <ReplyIcon />
                    <T>Reply</T>
                  </MenuItem>
                  {id && group && (
                    <MenuItem onClick={() => onPrivate(id)}>
                      <LockKeyholeIcon />
                      <T>Reply privately</T>
                    </MenuItem>
                  )}
                  <MenuItem onClick={onForward}>
                    <ForwardIcon />
                    <T>Forward</T>
                  </MenuItem>
                  {id && (
                    <MenuItem onClick={() => onOpen(id)}>
                      <ArrowUpRightIcon />
                      <T>Open thread</T>
                    </MenuItem>
                  )}
                </MenuPopup>
              </Menu>
              <Menu>
                <MenuTrigger
                  render={
                    <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Add a reaction`} />
                  }
                >
                  <SmilePlusIcon />
                </MenuTrigger>
                <MenuPopup side="top" className="w-56">
                  <div className="grid grid-cols-5 p-1">
                    {quickEmoji.map((e) => (
                      <MenuItem key={e} onClick={() => choose(e)} className="justify-center">
                        {e}
                      </MenuItem>
                    ))}
                  </div>
                </MenuPopup>
              </Menu>
              <Button
                size="icon-xs"
                className="@max-lg/message:hidden"
                variant="ghost-muted"
                aria-label={gt`Reply`}
                title={gt`Reply`}
                disabled={!onReply}
                onClick={onReply}
              >
                <ReplyIcon />
              </Button>
            </div>
          </div>
        </div>
        <div
          className={cn(
            "relative -mt-1.5 flex max-w-full flex-wrap gap-1 px-2 empty:hidden",
            mine && "justify-end",
          )}
        >
          <AnimatePresence initial={false}>
            {emojis.map((emoji) => {
              const people = message.reactions
                .filter((r) => r.emoji === emoji)
                .map((r) => display(r.author));
              return (
                <ReactionChip
                  key={emoji}
                  emoji={emoji}
                  people={people}
                  selected={emoji === yours}
                  expanded={show}
                  onToggle={() => setShow((s) => !s)}
                />
              );
            })}
          </AnimatePresence>
        </div>
        <AnimatePresence initial={false}>
          {show && emojis.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={spring.moderate}
              exit={{ opacity: 0, y: -4, scale: 0.96, transition: spring.moderate.exit }}
              className={cn(
                "mt-1 max-w-full space-y-1 rounded-xl bg-group-label px-2 py-1 text-xs text-group-ink",
                mine
                  ? "origin-top-right rtl:origin-top-left"
                  : "origin-top-left rtl:origin-top-right",
              )}
            >
              {message.reactions.map((r) => (
                <div key={r.author.threadId ?? "user"} className="wrap-anywhere">
                  {r.emoji} {display(r.author)}
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
        <GroupOutput environmentId={environmentId} message={message} />
      </div>
    </article>
  );
}

function GroupOutput({
  environmentId,
  message,
}: {
  environmentId: EnvironmentId;
  message: GroupChatMessage;
}) {
  return (
    message.output && (
      <div data-group-output="" className="mt-2 w-full min-w-0">
        {message.output.kind === "html" ? (
          <HtmlRenderFrame
            key={message.output.attachmentId}
            environmentId={environmentId}
            htmlRender={message.output}
            threadRef={undefined}
          />
        ) : (
          <ProposedPlanCard
            environmentId={environmentId}
            planMarkdown={message.output.markdown}
            cwd={undefined}
            workspaceRoot={undefined}
          />
        )}
      </div>
    )
  );
}
