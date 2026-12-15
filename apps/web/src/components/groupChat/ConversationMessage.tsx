import type { GroupChatMessage, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { projectMonogram } from "@t3tools/shared/projectMonogram";
import { isElectron } from "../../env";
import { projectColor } from "../../projectIdentity";
import { projectIconColorClassName } from "../../projectIconColors";
import { ProjectMonogram } from "../ProjectMonogram";
import { GroupSender } from "./GroupSender";
import { ReplyPreview } from "./ReplyPreview";
import { GROUP_MENTION_KIND, groupMentionMarkdown } from "./inlineMentions";
import ChatMarkdown from "../ChatMarkdown";
import {
  MESSAGE_BUBBLE_CLASS,
  MESSAGE_HEADING_LEVEL,
  MessageAuthorHeading,
  USER_MESSAGE_MARKDOWN,
  userMessageBubbleClass,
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
  UserRoundIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";

function UserAvatar() {
  const [failed, setFailed] = useState(false);
  return (
    <span
      aria-hidden
      className="inline-flex size-7 shrink-0 items-center justify-center self-start overflow-hidden rounded-full bg-muted text-muted-foreground"
    >
      {isElectron && !failed ? (
        <img
          src="/group-avatar.jpg"
          alt=""
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <UserRoundIcon className="size-4" />
      )}
    </span>
  );
}

const quickEmoji = ["👍", "❤️", "😂", "😮", "🙏", "👀", "🎉", "✅", "🤔", "👎"];

export function ConversationMessage({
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
  const color = id ? projectColor(id) : null;
  const tone = color ? projectIconColorClassName(color) : undefined;
  const display = (author: GroupChatMessage["author"]) =>
    author.threadId ? (names.get(author.threadId) ?? author.title) : gt`You`;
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
        "relative flex scroll-m-5 items-start gap-2 rounded-xl focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
        mine && "flex-row-reverse",
      )}
    >
      {color ? (
        <ProjectMonogram
          text={projectMonogram(display(message.author))}
          color={color}
          className="size-7 self-start"
        />
      ) : (
        <UserAvatar />
      )}
      <div
        className={cn(
          "flex min-w-0 max-w-[min(80%,calc(100%-4.5rem))] flex-col sm:max-w-[min(80%,calc(100%-6rem))]",
          mine ? "items-end" : "items-start",
        )}
      >
        <div
          className={cn(
            mine ? userMessageBubbleClass({ padded: false }) : MESSAGE_BUBBLE_CLASS,
            "group/msg max-w-full px-3 pt-2.5",
            emojis.length ? "pb-3" : "pb-2",
            mine
              ? "rounded-se-md"
              : "rounded-ss-md bg-card text-foreground ring-1 ring-inset ring-border/70",
          )}
        >
          {mine && <MessageAuthorHeading>{gt`You`}</MessageAuthorHeading>}
          {sender ? (
            <GroupSender thread={sender} className={tone} onOpen={onOpen} />
          ) : (
            id && (
              <button
                className={cn(
                  "mb-1 block max-w-full cursor-pointer truncate text-start text-xs font-semibold hover:underline",
                  tone,
                )}
                onClick={() => onOpen(id)}
                aria-label={message.author.title}
              >
                {display(message.author)}
              </button>
            )
          )}
          {message.forwarded && (
            <div className="mb-1 flex items-center gap-1 text-xs italic opacity-75">
              <ForwardIcon className="size-3" />
              <span className="truncate">{gt`Forwarded · ${{ author: display(message.forwarded.author) }}`}</span>
            </div>
          )}
          {message.reply && (
            <button
              type="button"
              className="mb-1.5 block w-full min-w-0 cursor-pointer rounded-lg hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => onJump(message.reply!.id)}
            >
              <ReplyPreview message={message.reply} names={names} />
            </button>
          )}
          <div className="flex min-w-0 flex-wrap items-end gap-x-2">
            <div className="min-w-0 max-w-full">
              {!inline && message.mentionAll && (
                <span className="me-1 font-semibold text-info-foreground">@all</span>
              )}
              {!inline &&
                message.mentions.map((t) => (
                  <button
                    key={t}
                    className="me-1 max-w-full cursor-pointer truncate align-bottom font-semibold text-info-foreground hover:underline"
                    onClick={() => onOpen(t)}
                  >
                    @{names.get(t) ?? t}
                  </button>
                ))}
              {(inline || !message.mentionOnly) && (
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
                              <span className="font-semibold text-info-foreground">{text}</span>
                            );
                          return (
                            <button
                              type="button"
                              className={cn(
                                "cursor-pointer text-start font-semibold wrap-anywhere hover:underline",
                                projectIconColorClassName(projectColor(target)),
                              )}
                              onClick={() => onOpen(target)}
                              data-markdown-copy={text}
                            >
                              {text}
                            </button>
                          );
                        }
                      : undefined
                  }
                  cwd={undefined}
                  lineBreaks
                  parseRawHtml={false}
                  className={mine ? "text-message-foreground user-message-markdown" : ""}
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
              className="ms-auto me-0 text-3xs leading-4 select-none"
              alwaysVisible
              timeOnly
            />
          </div>
          <div
            role="group"
            aria-label={gt`React, reply or forward`}
            className="transition-opacity sm:pointer-fine:pointer-events-none sm:pointer-fine:opacity-0 sm:pointer-fine:group-hover/msg:pointer-events-auto sm:pointer-fine:group-hover/msg:opacity-100 sm:pointer-fine:focus-within:pointer-events-auto sm:pointer-fine:focus-within:opacity-100 sm:pointer-fine:has-data-[popup-open]:opacity-100"
          >
            <div className="absolute -top-2 end-1 rounded-full bg-popover shadow-sm ring-1 ring-border/60">
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-xs-pill"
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
            </div>
            <div
              className={cn(
                "absolute top-1/2 flex -translate-y-1/2 items-center",
                mine ? "end-full flex-row-reverse pe-1" : "start-full ps-1",
              )}
            >
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-sm-pill"
                      variant="ghost-muted"
                      aria-label={gt`Add a reaction`}
                    />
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
                size="icon-sm-pill"
                className="max-sm:hidden"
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
                    "flex cursor-pointer items-center gap-1 rounded-full border bg-background px-1.5 text-xs leading-5 text-foreground shadow-xs",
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
          <div className="mt-1 max-w-full space-y-1 px-2 text-xs text-muted-foreground">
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
