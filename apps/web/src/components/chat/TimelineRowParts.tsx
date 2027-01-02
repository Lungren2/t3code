import { useMessages } from "gt-react";
import { createContext, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { type TimestampFormat } from "@t3tools/contracts/settings";
import {
  formatChatTimestampTooltip,
  formatDayAwareTimestamp,
  formatShortTimestamp,
} from "../../timestampFormat";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { MarkdownExtensions } from "~/markdown/wordsHast";

export const MESSAGE_HEADING_LEVEL = 3;
export const USER_MESSAGE_MARKDOWN: MarkdownExtensions = {
  userMessage: true,
  leadingWhitespace: true,
};
export function MessageTail({ mine = false }: { mine?: boolean }) {
  return (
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
  );
}
export const CONVERSATION_COLUMN =
  "conversation-room-column flex min-w-0 max-w-[calc(100%-5.75rem)] flex-col @lg/message:max-w-[min(72%,calc(100%-10rem))] @3xl/message:max-w-[min(62%,42rem)]";
const MESSAGE_BUBBLE_CLASS = "relative min-w-0 max-w-[80%] rounded-2xl";
export const MESSAGE_ACTIONS_CLASS =
  "flex items-center rounded-full bg-popover p-0.5 text-popover-foreground shadow-sm ring-1 ring-border";
export const MESSAGE_TIME_CLASS = "me-0 text-2xs leading-4 text-group-ink/90 select-none";
export const MESSAGE_BODY_CLASS =
  "text-inherit [--info-foreground:currentColor] [&_a]:underline! [&_a]:underline-offset-2";

export function conversationBubbleClass(mine: boolean) {
  return cn(
    MESSAGE_BUBBLE_CLASS,
    "conversation-bubble w-fit px-3 py-1.5 text-sm text-group-ink shadow-sm",
    mine
      ? "bg-group-outgoing [--code-block-backdrop:var(--color-group-outgoing)]"
      : "bg-group-incoming [--code-block-backdrop:var(--color-group-incoming)]",
  );
}
export const ASSISTANT_MESSAGE_CLASS = cn(
  conversationBubbleClass(false),
  "max-w-full [overflow-wrap:anywhere]",
);
export function userMessageBubbleClass({ filled = true, padded = true } = {}) {
  return cn(
    MESSAGE_BUBBLE_CLASS,
    "text-message-foreground",
    filled && "bg-message [--code-block-backdrop:var(--message-surface)]",
    padded && "p-3",
  );
}

/** How headings name the thread owner's messages. Unset, the reader is the owner: "You". */
export const OwnerMessageAuthorContext = createContext<string | undefined>(undefined);

/** True where the timeline shows a captain, whose sent messages are its replies and act like them. */
export const CaptainTimelineContext = createContext(false);

export function MessageAuthorHeading({ children }: { children: string }) {
  return <h3 className="sr-only select-none">{children}</h3>;
}

export function TimelineRowTimestamp({
  createdAt,
  timestampFormat,
  className,
  alwaysVisible = false,
  timeOnly = false,
}: {
  createdAt: string;
  timestampFormat: TimestampFormat;
  className?: string;
  alwaysVisible?: boolean;
  timeOnly?: boolean;
}) {
  const m = useMessages();
  return (
    <SharedTooltipTrigger
      holdPositionOnExit={!alwaysVisible}
      render={
        <span
          className={cn(
            "pointer-events-none absolute me-1 shrink-0 whitespace-nowrap rounded-md text-muted-foreground text-xs tabular-nums opacity-0 group-hover/timeline-row:pointer-events-auto group-hover/timeline-row:static group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:pointer-events-auto group-focus-within/timeline-row:static group-focus-within/timeline-row:opacity-100",
            alwaysVisible && "pointer-events-auto static opacity-100",
            className,
          )}
        />
      }
      label={formatChatTimestampTooltip(createdAt, timestampFormat, m)}
    >
      {timeOnly
        ? formatShortTimestamp(createdAt, timestampFormat)
        : formatDayAwareTimestamp(createdAt, timestampFormat, undefined, undefined, m)}
    </SharedTooltipTrigger>
  );
}

export function ActivityShimmerOverlay({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className="live-activity-focus pointer-events-none absolute inset-y-0 select-none"
    >
      <span className="live-activity-focus-counter block">
        <span className={cn("live-activity-focus-aligned block text-foreground", className)}>
          {children}
        </span>
      </span>
    </span>
  );
}
