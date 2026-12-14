import type { GroupChatMessage, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { projectMonogram } from "@t3tools/shared/projectMonogram";
import { isElectron } from "../../env";
import { projectColor } from "../../projectIdentity";
import { projectIconColorClassName } from "../../projectIconColors";
import { ProjectMonogram } from "../ProjectMonogram";
import { GroupSender } from "./GroupSender";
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
  CornerUpRightIcon,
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
  return (
    <article
      tabIndex={-1}
      data-chat-message={message.id}
      className={cn(
        "group/msg group/timeline-row @container/message relative flex scroll-m-5 items-end gap-2 rounded-xl focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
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
      <div className={cn("flex min-w-0 max-w-[80%] flex-col", mine ? "items-end" : "items-start")}>
        <div
          className={
            mine
              ? cn(userMessageBubbleClass(), "max-w-full rounded-se-md")
              : cn(
                  MESSAGE_BUBBLE_CLASS,
                  "max-w-full rounded-ss-md bg-card p-3 text-foreground ring-1 ring-inset ring-border/70",
                )
          }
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
              className="mb-1.5 block w-full max-w-full cursor-pointer rounded-md border-s-2 border-info bg-foreground/5 px-2 py-1 text-start text-xs hover:bg-foreground/10"
              onClick={() => onJump(message.reply!.id)}
            >
              <strong className="block truncate">{display(message.reply.author)}</strong>
              <span className="line-clamp-2 opacity-75 wrap-anywhere">{message.reply.text}</span>
            </button>
          )}
          {message.mentionAll && (
            <span className="me-1 font-semibold text-info-foreground">@all</span>
          )}
          {message.mentions.map((t) => (
            <button
              key={t}
              className="me-1 max-w-full cursor-pointer truncate align-bottom font-semibold text-info-foreground hover:underline"
              onClick={() => onOpen(t)}
            >
              @{names.get(t) ?? t}
            </button>
          ))}
          {!message.mentionOnly && (
            <ChatMarkdown
              text={message.text}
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
      <div
        className={cn(
          "flex shrink-0 items-center pb-1 transition-opacity @max-[28rem]/message:flex-col-reverse sm:opacity-0 sm:focus-within:opacity-100 sm:group-hover/msg:opacity-100 sm:pointer-coarse:opacity-100",
          mine && "flex-row-reverse",
        )}
      >
        <TimelineRowTimestamp
          createdAt={new Date(message.at).toISOString()}
          timestampFormat={timestampFormat}
          alwaysVisible
        />
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`React, reply or forward`}
              />
            }
          >
            <SmilePlusIcon />
          </MenuTrigger>
          <MenuPopup align={mine ? "end" : "start"} className="w-56">
            <div className="grid grid-cols-5 p-1">
              {quickEmoji.map((e) => (
                <MenuItem key={e} onClick={() => choose(e)} className="justify-center">
                  {e}
                </MenuItem>
              ))}
            </div>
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
        <Button
          size="icon-xs"
          className="max-sm:hidden"
          variant="ghost-muted"
          aria-label={gt`Reply`}
          title={gt`Reply`}
          onClick={onReply}
        >
          <CornerUpRightIcon />
        </Button>
      </div>
    </article>
  );
}
