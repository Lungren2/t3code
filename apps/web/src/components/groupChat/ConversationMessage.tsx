import type {
  ChatImageAttachment,
  EnvironmentId,
  GroupChatMessage,
  ThreadId,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { GroupAvatar, senderTone } from "./GroupAvatar";
import { useAssetUrls } from "../../assets/assetUrls";
import { AttachmentImage } from "../media/AttachmentImage";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { useGroupName } from "./GroupProfile";
import { GroupSender } from "./GroupSender";
import { ReplyPreview } from "./ReplyPreview";
import { GROUP_MENTION_KIND, groupMentionMarkdown } from "./inlineMentions";
import ChatMarkdown from "../ChatMarkdown";
import {
  MESSAGE_BUBBLE_CLASS,
  MESSAGE_HEADING_LEVEL,
  USER_MESSAGE_MARKDOWN,
  TimelineRowTimestamp,
} from "../chat/TimelineRowParts";
import { useClientSettings } from "../../hooks/useSettings";
import { useGT, T } from "gt-react";
import {
  ForwardIcon,
  ReplyIcon,
  SmilePlusIcon,
  ChevronDownIcon,
  LockKeyholeIcon,
  ArrowUpRightIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";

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

function GroupImages({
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
    <div className={cn("mb-1 grid max-w-full gap-1", single ? "w-fit" : "w-80 grid-cols-2")}>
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
                single ? "max-h-64 max-w-full object-contain" : "aspect-4/3 w-full object-cover"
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

const quickEmoji = ["👍", "❤️", "😂", "😮", "🙏", "👀", "🎉", "✅", "🤔", "👎"];

export function ConversationMessage({
  environmentId,
  message,
  sender,
  names,
  react,
  onReply,
  onForward,
  onPrivate,
  onOpen,
  onJump,
  group,
}: {
  environmentId: EnvironmentId;
  message: GroupChatMessage;
  sender: EnvironmentThreadShell | undefined;
  names: ReadonlyMap<ThreadId, string>;
  react: (emoji: string | null) => void;
  onReply: () => void;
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
  const inline = spans && spans.length > 0;
  return (
    <article
      tabIndex={-1}
      data-chat-message={message.id}
      className={cn(
        "@container/message relative flex w-full scroll-m-5 items-start gap-4 rounded-xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-group-ink",
        mine && "flex-row-reverse",
      )}
    >
      <GroupAvatar id={id} />
      <div
        className={cn(
          "flex min-w-0 max-w-[calc(100%-8.5rem)] flex-col @lg/message:max-w-[min(72%,calc(100%-10rem))] @3xl/message:max-w-[min(62%,42rem)]",
          mine ? "items-end" : "items-start",
        )}
      >
        <h3
          className={cn(
            "mb-1 max-w-full truncate rounded-full bg-group-label/85 text-xs/6 font-semibold shadow-xs",
            tone,
          )}
        >
          {sender ? (
            <GroupSender thread={sender} onOpen={onOpen} />
          ) : id ? (
            <button
              className="block min-h-6 max-w-full min-w-6 cursor-pointer truncate rounded-full px-2 text-start hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current"
              onClick={() => onOpen(id)}
              aria-label={message.author.title}
            >
              {display(message.author)}
            </button>
          ) : (
            <span className="block truncate px-2" dir="auto">
              {name}
            </span>
          )}
        </h3>
        <div
          className={cn(
            MESSAGE_BUBBLE_CLASS,
            "group/msg w-fit max-w-full px-3.5 pt-2 text-sm text-group-ink shadow-sm",
            emojis.length ? "pb-3" : "pb-2",
            mine ? "rounded-se-none bg-group-outgoing" : "rounded-ss-none bg-group-incoming",
          )}
        >
          <svg
            aria-hidden
            viewBox="0 0 14 16"
            className={cn(
              "pointer-events-none absolute top-0 h-4 w-3.5 rtl:-scale-x-100 forced-colors:hidden",
              mine
                ? "-end-3 -scale-x-100 fill-group-outgoing rtl:scale-x-100"
                : "-start-3 fill-group-incoming",
            )}
          >
            <path d="M14 0H4C1 0 .5 3 2.7 4.8C8 9 12 12 12 16H14Z" />
          </svg>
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
              <ReplyPreview message={message.reply} names={names} />
            </button>
          )}
          {message.attachments && message.attachments.length > 0 && (
            <GroupImages environmentId={environmentId} attachments={message.attachments} />
          )}
          <div className="flex min-w-0 flex-wrap items-end gap-x-2">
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
              {!message.imageOnly && (inline || !message.mentionOnly) && (
                <ChatMarkdown
                  text={inline ? groupMentionMarkdown(message.text, spans) : message.text}
                  renderContextReference={
                    inline
                      ? ({ kind, contextId, label }) => {
                          const tag =
                            kind === GROUP_MENTION_KIND ? spans[Number(contextId)] : undefined;
                          if (!tag) return <span>{label}</span>;
                          const text = message.text.slice(tag.start, tag.end);
                          const target = tag.threadId;
                          if (target === null)
                            return (
                              <span className={cn(mentionClass, senderTone(null))}>{text}</span>
                            );
                          return <ThreadMention id={target} text={text} onOpen={onOpen} />;
                        }
                      : undefined
                  }
                  cwd={undefined}
                  lineBreaks
                  parseRawHtml={false}
                  className={cn(
                    "text-inherit [--info-foreground:currentColor] [&_a]:underline! [&_a]:underline-offset-2",
                    mine && "user-message-markdown",
                  )}
                  extensions={mine ? USER_MESSAGE_MARKDOWN : undefined}
                  headingLevelOffset={MESSAGE_HEADING_LEVEL}
                />
              )}
              {message.undelivered.length > 0 && (
                <div className="clear-both pt-1 text-xs font-medium">{gt`Not notified: ${{ titles: message.undelivered.map((t) => names.get(t) ?? t).join(", ") }}`}</div>
              )}
            </div>
            <TimelineRowTimestamp
              createdAt={new Date(message.at).toISOString()}
              timestampFormat={timestampFormat}
              className="ms-auto me-0 text-2xs leading-4 text-group-ink/90 select-none"
              alwaysVisible
              timeOnly
            />
          </div>
          <div
            role="group"
            aria-label={gt`React, reply or forward`}
            className={cn(
              "absolute top-1/2 -translate-y-1/2 px-1 transition-opacity pointer-fine:pointer-events-none pointer-fine:opacity-0 pointer-fine:group-hover/msg:pointer-events-auto pointer-fine:group-hover/msg:opacity-100 pointer-fine:focus-within:pointer-events-auto pointer-fine:focus-within:opacity-100 pointer-fine:has-data-[popup-open]:opacity-100",
              mine ? "end-full" : "start-full",
            )}
          >
            <div
              className={cn(
                "flex items-center rounded-full bg-popover p-0.5 text-popover-foreground shadow-sm ring-1 ring-border",
                mine && "flex-row-reverse",
              )}
            >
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
                  <MenuItem onClick={onReply}>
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
                onClick={onReply}
              >
                <ReplyIcon />
              </Button>
            </div>
          </div>
        </div>
        {emojis.length > 0 && (
          <div
            className={cn(
              "relative -mt-1.5 flex max-w-full flex-wrap gap-1 px-2",
              mine && "justify-end",
            )}
          >
            {emojis.map((emoji) => {
              const people = message.reactions
                .filter((r) => r.emoji === emoji)
                .map((r) => display(r.author));
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-expanded={show}
                  aria-label={emoji + " " + people.join(", ")}
                  className={cn(
                    "flex cursor-pointer items-center gap-1 rounded-full border bg-popover px-2 text-sm leading-6 text-popover-foreground shadow-sm",
                    emoji === yours && "border-info",
                  )}
                >
                  {emoji}
                  {people.length > 1 ? people.length : null}
                </button>
              );
            })}
          </div>
        )}
        {show && emojis.length > 0 && (
          <div className="mt-1 max-w-full space-y-1 rounded-xl bg-group-label px-2 py-1 text-xs text-group-ink">
            {message.reactions.map((r) => (
              <div key={r.author.threadId ?? "user"} className="wrap-anywhere">
                {r.emoji} {display(r.author)}
              </div>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}
