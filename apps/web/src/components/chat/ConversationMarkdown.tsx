import type { ComponentProps } from "react";
import ChatMarkdown from "../ChatMarkdown";
import { cn } from "~/lib/utils";
import {
  MESSAGE_BODY_CLASS,
  MESSAGE_HEADING_LEVEL,
  USER_MESSAGE_MARKDOWN,
} from "./TimelineRowParts";

// Keep the upstream renderer and its capabilities. A room never inherits a thread's
// filesystem context, command handlers or HTML trust from its author.
type Content = Omit<
  ComponentProps<typeof ChatMarkdown>,
  | "extensions"
  | "headingLevelOffset"
  | "renderInsights"
  | "previewMarkdownFences"
  | "parseRawHtml"
  | "className"
>;
type Props =
  | (Content & { surface: "thread" })
  | (Pick<Content, "text" | "renderContextReference" | "lineBreaks"> & { surface: "room" });
export function ConversationMarkdown({
  user = false,
  surface,
  ...props
}: Props & { user?: boolean }) {
  // Standalone links get a local host label. Do not fetch arbitrary URLs to unfurl them.
  const address = props.text.trim();
  const host =
    /^https?:\/\/[^\s]+$/iu.test(address) && URL.canParse(address) ? new URL(address).host : "";
  return (
    <>
      {host && (
        <span
          aria-hidden
          data-thread-find-ignore
          className="mb-1 block truncate rounded-lg bg-group-ink/10 px-2 py-1.5 text-xs font-semibold select-none"
        >
          {host}
        </span>
      )}
      <ChatMarkdown
        {...props}
        cwd={"cwd" in props ? props.cwd : undefined}
        renderInsights={!user}
        previewMarkdownFences={!user}
        parseRawHtml={!user && surface === "thread"}
        extensions={user ? USER_MESSAGE_MARKDOWN : undefined}
        headingLevelOffset={MESSAGE_HEADING_LEVEL}
        className={cn(
          MESSAGE_BODY_CLASS,
          user && "user-message-markdown",
          user && surface === "thread" && "text-message-foreground",
        )}
      />
    </>
  );
}
